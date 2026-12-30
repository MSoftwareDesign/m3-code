cask "m3-code" do
  version "0.1.88"
  sha256 "b291c2016cb3093656ccb69b923bed5477e5ae036f94d001880c28bb54593fa3"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
