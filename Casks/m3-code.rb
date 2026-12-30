cask "m3-code" do
  version "0.1.87"
  sha256 "c982aea2a32668140a698cf8dc58315e57bb6324838f6c884d8660272d318a1a"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
