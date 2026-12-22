cask "m3-code" do
  version "0.1.40"
  sha256 "2ef2c77a7919c0c3cbca2fdd8cbbce8a2ba556cfbe06bb8dbab9e5451f67ab8a"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
