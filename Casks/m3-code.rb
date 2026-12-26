cask "m3-code" do
  version "0.1.53"
  sha256 "dd4e4930fed81a5b7e9ee7a9c947da04543e154dc1b91885b8feacad806b7fe7"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
